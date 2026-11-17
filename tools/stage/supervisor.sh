#!/usr/bin/env bash
# tools/stage/supervisor.sh - the stage supervisord, in its OWN venv ~/platform/venv-tools. RUNS ON THE HOST ONLY.
#
#   supervisor.sh setup     create the venv (python 3.14), pip install supervisor, install the config with an EMPTY program set
#   supervisor.sh start     start supervisord detached, role marker VIN_PLATFORM_ROLE=supervisor, no program, no port
#   supervisor.sh stop | status | ctl <supervisorctl args>
#
# Note for the watchdog: supervisord runs under a python interpreter, so until the role allow-list is installed on the host the
# live watchdog (~/watchdog.sh) would count it as a job and could SIGSTOP or SIGTERM it under heat, memory or load. Two protections: the
# role marker (effective once P0.8 is installed) and an identifier containing "watchdog" on its command line (effective NOW, because the
# original watchdog skips such command lines). can-start.sh refuses to start any stage python program until P0.8 is installed.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=supervisor
. "$HERE/lib.sh"

VENV=$PLATFORM/venv-tools
SUPDIR=$PLATFORM/supervisor
CONF=$SUPDIR/supervisord.conf
SOCK=$RUN/supervisor.sock
PIDF=$RUN/supervisord.pid
SUPVER=${SUPERVISOR_VERSION:-4.3.0}

cmd_setup() {
  mkdir -p "$SUPDIR/conf.d" "$RUN" "$LOGS"
  if [ ! -x "$VENV/bin/python" ]; then
    python3.14 -m venv "$VENV" || die "venv creation failed"
    log "setup: venv created at $VENV ($("$VENV/bin/python" --version))"
  fi
  if ! "$VENV/bin/python" -c 'import supervisor' >/dev/null 2>&1; then
    "$VENV/bin/python" -m pip install --quiet --disable-pip-version-check "supervisor==$SUPVER" > "$LOGS/venv-tools-pip.log" 2>&1 \
      || die "pip install supervisor==$SUPVER failed (see $LOGS/venv-tools-pip.log)"
  fi
  "$VENV/bin/python" -m pip freeze 2>/dev/null > "$PLATFORM/venv-tools.requirements.txt"
  cp "$HERE/supervisord.conf" "$CONF"
  chmod 600 "$CONF"
  log "setup: supervisor $("$VENV/bin/python" -c 'import supervisor.options as o; print(o.VERSION)' 2>/dev/null) installed, config $CONF, programs: $(ls "$SUPDIR/conf.d" | wc -l) file(s) in conf.d, $(grep -c '^\[program:' "$CONF") in the main file"
}

running() { pidfile_alive "$PIDF"; }

cmd_start() {
  [ -x "$VENV/bin/supervisord" ] && [ -f "$CONF" ] || die "not set up (run: supervisor.sh setup)"
  running && { log "start: supervisord already running (pid $(cat "$PIDF"))"; return 0; }
  rm -f "$SOCK"
  # detached from the caller; the role marker lets the watchdog and the memory guard tell it apart
  # -i: the supervisor identifier. Its text contains "watchdog" on purpose: the LIVE watchdog (until P0.8 is installed) skips any command
  # line that matches uvicorn|demandlab.monitor|watchdog|vite|dist/main, so this keeps the stage supervisord out of its job list even
  # while ~/watchdog.sh is still the original. The role marker protects it under the new watchdog as well.
  VIN_PLATFORM_ROLE=supervisor VIN_STAGE=1 setsid "$VENV/bin/supervisord" -i vin-stage-supervisor-not-a-watchdog-job -c "$CONF" > /dev/null 2>&1 < /dev/null
  local i
  for i in $(seq 1 20); do running && [ -S "$SOCK" ] && break; sleep 0.5; done
  running || die "supervisord did not start (see $LOGS/supervisord.log)"
  log "start: supervisord running (pid $(cat "$PIDF")), socket $SOCK, programs: $("$VENV/bin/supervisorctl" -c "$CONF" status 2>&1 | grep -c 'RUNNING\|STOPPED\|FATAL\|STARTING')"
}

cmd_stop() {
  running || { log "stop: supervisord not running"; return 0; }
  "$VENV/bin/supervisorctl" -c "$CONF" shutdown > /dev/null 2>&1 || kill -TERM "$(cat "$PIDF")" 2>/dev/null || true
  local i
  for i in $(seq 1 30); do running || break; sleep 0.5; done
  running && die "supervisord did not stop"
  log "stop: supervisord stopped"
}

cmd_status() {
  if running; then
    echo "supervisord: running, pid $(cat "$PIDF"), socket $SOCK"
    "$VENV/bin/supervisorctl" -c "$CONF" status 2>&1 | sed 's/^/  /'
    [ -z "$("$VENV/bin/supervisorctl" -c "$CONF" status 2>&1 | grep -v '^$')" ] && echo "  (no programs)"
  else
    echo "supervisord: stopped"; return 1
  fi
}

case "${1:-help}" in
  setup) cmd_setup;;
  start) cmd_start;;
  stop) cmd_stop;;
  status) cmd_status;;
  ctl) shift; "$VENV/bin/supervisorctl" -c "$CONF" "$@";;
  *) sed -n '2,10p' "${BASH_SOURCE[0]}"; exit 2;;
esac
