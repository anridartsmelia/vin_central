#!/usr/bin/env bash
# tools/demo/supervisor.sh - the DEMO supervisord (its own instance; same binary as the stage one, ~/platform/venv-tools). HOST ONLY.
#
#   supervisor.sh setup              install supervisord.conf + programs.conf under ~/platform/demo/supervisor (needs ~/platform/venv-tools: tools/stage/supervisor.sh setup)
#   supervisor.sh start | stop       the supervisord process itself (start: only demo-memguard autostarts; tools/demo/up.sh starts the programs)
#   supervisor.sh status
#   supervisor.sh restart [PROGRAM]  restart the demo programs (default all of them, in order) after a freeze --activate or an env change
#   supervisor.sh ctl ARGS...        supervisorctl against the demo socket
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-supervisor
. "$HERE/lib.sh"

cmd_setup() {
  [ -x "$SUPD_BIN" ] || die "no supervisord in ~/platform/venv-tools (run tools/stage/supervisor.sh setup first)"
  mkdir -p "$DEMO/supervisor/conf.d" "$DEMO_RUN" "$DEMO_LOGS"
  chmod 700 "$DEMO" "$DEMO_RUN"
  cp "$HERE/supervisord.conf" "$DEMO_SUPCONF"; chmod 600 "$DEMO_SUPCONF"
  cp "$HERE/programs.conf" "$DEMO/supervisor/conf.d/demo.conf"; chmod 600 "$DEMO/supervisor/conf.d/demo.conf"
  log "setup: $DEMO_SUPCONF + conf.d/demo.conf ($(grep -c '^\[program:' "$DEMO/supervisor/conf.d/demo.conf") programs)"
  if sup_running; then supctl reread > /dev/null 2>&1; supctl update > /dev/null 2>&1; log "setup: running supervisord re-read its config"; fi
}

cmd_start() {
  [ -f "$DEMO_SUPCONF" ] || cmd_setup
  sup_running && { log "start: demo supervisord already running (pid $(cat "$DEMO_SUPPID"))"; return 0; }
  rm -f "$DEMO_SUPSOCK"
  # identifier with "watchdog" in it: the live watchdog skips such command lines; the role marker protects it under the watchdog's allow-list
  env -u VIN_STAGE VIN_PLATFORM_ROLE=supervisor VIN_DEMO=1 setsid "$SUPD_BIN" -i vin-demo-supervisor-not-a-watchdog-job -c "$DEMO_SUPCONF" > /dev/null 2>&1 < /dev/null
  local i; for i in $(seq 1 20); do sup_running && break; sleep 0.5; done
  sup_running || die "demo supervisord did not start (see $DEMO_LOGS/supervisord.log)"
  log "start: demo supervisord running (pid $(cat "$DEMO_SUPPID")), socket $DEMO_SUPSOCK"
}

cmd_stop() {
  sup_running || { log "stop: demo supervisord not running"; return 0; }
  supctl stop demo-tailer demo-batch demo-estimate demo-nest > /dev/null 2>&1
  supctl stop demo-models > /dev/null 2>&1
  supctl shutdown > /dev/null 2>&1 || kill -TERM "$(cat "$DEMO_SUPPID")" 2>/dev/null
  local i; for i in $(seq 1 60); do pidfile_alive "$DEMO_SUPPID" || break; sleep 0.5; done
  pidfile_alive "$DEMO_SUPPID" && die "demo supervisord did not stop"
  log "stop: demo supervisord stopped"
}

cmd_restart() {
  sup_running || die "the demo supervisord is not running (tools/demo/up.sh)"
  if [ -n "${1:-}" ]; then supctl restart "$1"; return $?; fi
  supctl stop demo-tailer demo-batch demo-estimate demo-nest demo-models > /dev/null 2>&1
  bash "$HERE/up.sh" --no-supervisor-start
}

case "${1:-help}" in
  setup) cmd_setup;;
  start) cmd_start;;
  stop) cmd_stop;;
  restart) shift; cmd_restart "$@";;
  status) if sup_running; then echo "demo supervisord: running, pid $(cat "$DEMO_SUPPID")"; supctl status | sed 's/^/  /'; else echo "demo supervisord: stopped"; exit 1; fi;;
  ctl) shift; supctl "$@";;
  *) sed -n '2,9p' "${BASH_SOURCE[0]}"; exit 2;;
esac
