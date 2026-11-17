#!/usr/bin/env bash
# tools/demo/up.sh - start the demo: supervisord, then demo-models (waits for /readyz), then demo-nest and the workers. HOST ONLY.
#
#   up.sh [--only models,nest,estimate,batch,tailer] [--no-supervisor-start]
#
# Needs: an active frozen release (freeze.sh <label> --activate), the env files (gen-env.sh), the database (refresh-from-live.sh), the stage
# cluster running (it hosts vin_central_demo). Nest binds what ~/platform/demo/net.env says (default 127.0.0.1:8080; go-live.sh changes it).
# Records what it started in ~/platform/demo/run/demo.want (ensure.sh brings exactly that back after a reboot) and removes demo.down.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-up
. "$HERE/lib.sh"
ONLY="models nest estimate batch tailer"; SUPSTART=1
while [ $# -gt 0 ]; do
  case "$1" in
    --only) ONLY=$(echo "${2:-}" | tr ',' ' '); shift 2;;
    --no-supervisor-start) SUPSTART=0; shift;;
    *) die "unknown argument $1";;
  esac
done
[ -e "$DEMO_CURRENT" ] || die "no active demo release (tools/demo/freeze.sh <label> --activate)"
"$STAGE_TOOLS_DIR/pg-stage.sh" status > /dev/null 2>&1 || die "the stage cluster (which hosts $DEMO_DB) is not running: tools/stage/pg-stage.sh start"
[ -n "$("$STAGE_TOOLS_DIR/pg-stage.sh" psql -At -d postgres -c "SELECT 1 FROM pg_database WHERE datname='$DEMO_DB'")" ] || die "no database $DEMO_DB (tools/demo/refresh-from-live.sh)"
rm -f "$DEMO_RUN/demo.down"
[ "$SUPSTART" = 1 ] && bash "$HERE/supervisor.sh" start
sup_running || die "the demo supervisord is not running"
printf '%s\n%s\n' "$(date -u +%FT%TZ)" "$ONLY" > "$DEMO_RUN/demo.want"

for c in $ONLY; do
  case "$c" in models|nest|estimate|batch|tailer) :;; *) die "unknown component $c";; esac
done
if echo " $ONLY " | grep -q ' models '; then
  supctl start demo-models > /dev/null 2>&1 || { tail -15 "$DEMO_LOGS/models.log" | cut -c1-300; die "demo-models did not start"; }
  for i in $(seq 1 180); do
    curl -fsS --max-time 2 "http://127.0.0.1:$DEMO_PY_PORT/readyz" > /dev/null 2>&1 && { log "demo-models ready (/readyz) after ${i}s"; break; }
    sleep 1
  done
  curl -fsS --max-time 2 "http://127.0.0.1:$DEMO_PY_PORT/readyz" > /dev/null 2>&1 || log "WARN: demo-models is up but /readyz is not ready yet (store loading? $DEMO_LOGS/models.log)"
fi
for c in nest estimate batch tailer; do
  echo " $ONLY " | grep -q " $c " || continue
  supctl start "demo-$c" > /dev/null 2>&1 || { tail -15 "$DEMO_LOGS/$c.log" | cut -c1-300; die "demo-$c did not start"; }
done
bash "$HERE/status.sh" --brief
