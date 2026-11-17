#!/usr/bin/env bash
# tools/demo/rollback-db.sh - swap the demo database back to the copy before the last refresh (vin_central_demo_prev). HOST ONLY.
# Stops the demo programs that run, swaps vin_central_demo <-> vin_central_demo_prev (by renaming), starts them again.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-rollback-db
. "$HERE/lib.sh"
sq() { "$STAGE_TOOLS_DIR/pg-stage.sh" psql -At -v ON_ERROR_STOP=1 -d postgres -c "$1"; }
[ -n "$(sq "SELECT 1 FROM pg_database WHERE datname='${DEMO_DB}_prev'")" ] || die "no ${DEMO_DB}_prev to roll back to"
was=""
if sup_running; then
  was=$(supctl status 2>/dev/null | awk '$2=="RUNNING" && $1 ~ /^demo-(nest|models|estimate|batch|tailer)/ {print $1}' | tr '\n' ' ')
  supctl stop demo-tailer demo-batch demo-estimate demo-nest demo-models > /dev/null 2>&1
fi
for d in "$DEMO_DB" "${DEMO_DB}_prev"; do sq "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$d'" > /dev/null; done
sq "ALTER DATABASE $DEMO_DB RENAME TO ${DEMO_DB}_swap" > /dev/null || die "rename failed"
sq "ALTER DATABASE ${DEMO_DB}_prev RENAME TO $DEMO_DB" > /dev/null || die "rename failed"
sq "ALTER DATABASE ${DEMO_DB}_swap RENAME TO ${DEMO_DB}_prev" > /dev/null || die "rename failed"
log "rollback-db: $DEMO_DB is now the previous copy; the newer one is ${DEMO_DB}_prev"
[ -n "$was" ] && bash "$HERE/up.sh" --no-supervisor-start
exit 0
