#!/usr/bin/env bash
# tools/stage/ensure.sh - keep the stage scaffold up; silent when everything is fine. RUNS ON THE HOST ONLY.
# Meant for the every-minute cron line that a later package installs through tools/cron-install.sh (cron.d is not owned).
# Does nothing while ~/platform/run/stage.down exists (down.sh wrote it). Never starts a stage application.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=ensure
STAGE_ECHO=0
. "$HERE/lib.sh"
mkdir -p "$PLATFORM/locks" "$RUN"
exec 7>"$PLATFORM/locks/stage-ensure.lock"
flock -n 7 || exit 0
[ -e "$RUN/stage.down" ] && exit 0
fixed=0
if [ -f "$PG_DIR/PG_VERSION" ] && ! pg_ctl -D "$PG_DIR" status >/dev/null 2>&1; then
  port_guard "$STAGE_PG_PORT" "$PG_DIR/postmaster.pid" && "$HERE/pg-stage.sh" start >/dev/null 2>&1 && { log "ensure: restarted the stage cluster"; fixed=1; }
fi
if [ -x "$PLATFORM/venv-tools/bin/supervisord" ] && ! pidfile_alive "$RUN/supervisord.pid"; then
  "$HERE/supervisor.sh" start >/dev/null 2>&1 && { log "ensure: restarted supervisord"; fixed=1; }
fi
if ! pidfile_alive "$RUN/memguard.pid"; then
  env -u VIN_STAGE -u VIN_PLATFORM_ROLE setsid nohup "$HERE/memguard.sh" > /dev/null 2>&1 < /dev/null &
  sleep 1; log "ensure: restarted memguard"; fixed=1
fi
exit 0
