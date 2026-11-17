#!/usr/bin/env bash
# tools/demo/down.sh - stop the demo (workers first, models last) and its supervisord; writes ~/platform/demo/run/demo.down so ensure.sh
# does not bring it back. The database vin_central_demo, the release and the env files stay. HOST ONLY.
#   down.sh [--keep-supervisor]
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-down
. "$HERE/lib.sh"
mkdir -p "$DEMO_RUN"
date -u +%FT%TZ > "$DEMO_RUN/demo.down"
if sup_running; then
  supctl stop demo-tailer demo-batch demo-estimate > /dev/null 2>&1
  supctl stop demo-nest > /dev/null 2>&1
  supctl stop demo-models > /dev/null 2>&1
  [ "${1:-}" = --keep-supervisor ] || bash "$HERE/supervisor.sh" stop
fi
log "demo down ($DEMO_RUN/demo.down written; tools/demo/up.sh brings it back)"
