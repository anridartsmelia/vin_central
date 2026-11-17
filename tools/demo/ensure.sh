#!/usr/bin/env bash
# tools/demo/ensure.sh - keep the demo up; silent when everything is fine. For the every-minute cron line (40-demo.cron.pending), which is
# installed ONLY through tools/cron-install.sh. HOST ONLY.
# Does nothing while ~/platform/demo/run/demo.down exists, or before up.sh ever ran (no demo.want). After a reboot it starts the stage
# cluster (the demo database lives there) if it is down, the demo supervisord, and every program named in demo.want that is not RUNNING
# (a FATAL program, e.g. after a refused start under memory pressure, is started again once the gate allows it).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-ensure
STAGE_ECHO=0
. "$HERE/lib.sh"
mkdir -p "$PLATFORM/locks" "$DEMO_RUN"
exec 7>"$PLATFORM/locks/demo-ensure.lock"
flock -n 7 || exit 0
[ -e "$DEMO_RUN/demo.down" ] && exit 0
[ -f "$DEMO_RUN/demo.want" ] || exit 0
if [ -f "$PG_DIR/PG_VERSION" ] && ! pg_ctl -D "$PG_DIR" status > /dev/null 2>&1; then
  port_guard "$STAGE_PG_PORT" "$PG_DIR/postmaster.pid" && "$STAGE_TOOLS_DIR/pg-stage.sh" start > /dev/null 2>&1 && log "ensure: started the stage cluster (hosts $DEMO_DB)"
fi
if ! sup_running; then bash "$HERE/supervisor.sh" start > /dev/null 2>&1 && log "ensure: started the demo supervisord"; fi
sup_running || exit 0
want=$(sed -n 2p "$DEMO_RUN/demo.want")
for c in models nest estimate batch tailer; do
  echo " $want " | grep -q " $c " || continue
  st=$(supctl status "demo-$c" 2>/dev/null | awk '{print $2}')
  case "$st" in RUNNING|STARTING|STOPPING) continue;; esac
  supctl start "demo-$c" > /dev/null 2>&1 && log "ensure: started demo-$c (was ${st:-unknown})"
  [ "$c" = models ] && sleep 20
done
exit 0
